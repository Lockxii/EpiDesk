import { createContext,useContext,useState,useEffect,useRef,useCallback,useMemo } from 'react';
import type { ReactNode } from 'react';
import { initialWorkspace,now,uid,localDate } from './model';
import type { Workspace } from './model';
import { loadData,persistData,errorText,native,notify,prepareWorkspace } from './bridge';
import { invoke } from '@tauri-apps/api/core';
import { timerValue,sessionMinutes,restoreTimer,TIMER_LIMIT } from './focus-timing';
import type { Timer } from './focus-timing';
import { fontFamily,loadFont } from './fonts';
import { onAgentAction } from './agent-actions';

type Setter = (change:Workspace|((prev:Workspace)=>Workspace))=>void;
export type ToastAction = {label:string;run:()=>void};
type Toast = {id:number,text:string,error:boolean,action?:ToastAction};
type StoreValue = {
  data:Workspace;update:Setter;current:()=>Workspace;ready:boolean;loadError:string;saveError:string;
  toast:(message:string,error?:boolean,action?:ToastAction)=>void;
  timer:Timer;setTimer:React.Dispatch<React.SetStateAction<Timer>>;
  finishTimer:()=>void;activityError:string;
  retrySave:()=>void;flush:()=>Promise<void>;recover:(data:Workspace)=>Promise<void>;
};
// Short local chime: no audio file, no network.
function chime(soft=false){try{const Audio=window.AudioContext||(window as unknown as {webkitAudioContext?:typeof AudioContext}).webkitAudioContext;if(!Audio)return;const context=new Audio();(soft?[659.25,523.25]:[523.25,659.25,783.99]).forEach((frequency,index)=>{const oscillator=context.createOscillator(),gain=context.createGain(),at=context.currentTime+index*.16;oscillator.type='sine';oscillator.frequency.value=frequency;gain.gain.setValueAtTime(0,at);gain.gain.linearRampToValueAtTime(.16,at+.02);gain.gain.exponentialRampToValueAtTime(.001,at+.55);oscillator.connect(gain).connect(context.destination);oscillator.start(at);oscillator.stop(at+.6);});setTimeout(()=>{void context.close();},1600);}catch{/* Le son reste facultatif. */}}
// Three contexts so a clock tick or a toast never re-renders the pages that only read the workspace.
const Context=createContext<StoreValue|null>(null);
const SecondsContext=createContext(0);
const StatusContext=createContext<{saving:boolean;toasts:Toast[];dismissToast:(id:number)=>void}>({saving:false,toasts:[],dismissToast:()=>{}});
const ACTIVITY_COMMIT_POLLS=6;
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
    if(value){const prepared=await prepareWorkspace(value,true);if(alive&&prepared!==value&&dataRef.current===value)update(prepared);}
  }).catch(e=>{if(alive)setLoadError(errorText(e));});return()=>{alive=false;};},[update]);
  useEffect(()=>{const visibility=()=>{if(document.visibilityState==='hidden')void flush().catch(()=>{});};const before=(e:BeforeUnloadEvent)=>{if(dirty.current){void flush().catch(()=>{});e.preventDefault();}};document.addEventListener('visibilitychange',visibility);window.addEventListener('beforeunload',before);return()=>{document.removeEventListener('visibilitychange',visibility);window.removeEventListener('beforeunload',before);};},[flush]);
  useEffect(()=>{const media=matchMedia('(prefers-color-scheme: light)');const apply=()=>{document.documentElement.dataset.theme=data.settings.theme==='system'?(media.matches?'light':'dark'):data.settings.theme;document.documentElement.dataset.motion=data.settings.reduceMotion?'reduce':'normal';document.documentElement.dataset.radius=data.settings.radius;document.documentElement.style.setProperty('--brand',data.settings.accent);};apply();media.addEventListener('change',apply);return()=>media.removeEventListener('change',apply);},[data.settings.theme,data.settings.reduceMotion,data.settings.radius,data.settings.accent]);
  // Fonts and reading preferences: only the chosen font files are fetched.
  useEffect(()=>{const root=document.documentElement,{font,notesFont,density,notesSize,notesWidth}=data.settings;void loadFont(font);if(notesFont!=='same')void loadFont(notesFont);root.style.setProperty('--font-ui',fontFamily(font));root.style.setProperty('--font-notes',notesFont==='same'?fontFamily(font):fontFamily(notesFont));if(font==='poppins')delete root.dataset.font;else root.dataset.font=font;root.dataset.density=density;root.dataset.notesSize=notesSize;root.dataset.notesWidth=notesWidth;},[data.settings.font,data.settings.notesFont,data.settings.density,data.settings.notesSize,data.settings.notesWidth]);
  const restoredTimer=useRef(false);
  const [timer,setTimer]=useState<Timer>(()=>{try{const restored=restoreTimer(JSON.parse(localStorage.getItem('epidesk-focus')||'null'));if(restored){restoredTimer.current=true;return restored;}}catch{/* Invalid interrupted snapshot: start clean. */}return{running:false,endAt:0,remaining:25*60,total:25*60,mode:'focus',projectId:''};});
  // An agent's tool may start a focus session, unless a timer is already running.
  const timerNow=useRef(timer);timerNow.current=timer;
  useEffect(()=>onAgentAction(action=>{if(action.type!=='focus')return undefined;if(timerNow.current.running)return 'Un minuteur tourne déjà : arrête-le avant d’en lancer un autre.';const length=action.minutes*60;setTimer(t=>({...t,mode:'focus',running:true,remaining:length,total:length,endAt:Date.now()+length*1000,projectId:action.projectId}));return '';}),[]);
  useEffect(()=>{if(!ready)return;if(restoredTimer.current){restoredTimer.current=false;return;}setTimer(t=>!t.running&&t.mode==='focus'&&t.remaining===t.total?{...t,remaining:data.settings.focusMinutes*60,total:data.settings.focusMinutes*60}:t);},[data.settings.focusMinutes,ready]);
  // Promethee's sessionTicker uses a monotonic anchor. Intervals repaint; they never own elapsed time.
  const [clock,setClock]=useState(performance.now());
  const anchor=useRef({timer,at:performance.now()});
  if(anchor.current.timer!==timer)anchor.current={timer,at:performance.now()};
  const seconds=timer.running?timerValue(timer,clock-anchor.current.at):timer.remaining;
  const currentSeconds=useRef(seconds);currentSeconds.current=seconds;
  // The interval checks four times a second but only repaints when the displayed second changes.
  useEffect(()=>{if(!timer.running)return;let previous=performance.now();const interval=setInterval(()=>{const tick=performance.now();if(tick-previous>30000){setTimer(t=>({...t,running:false,remaining:currentSeconds.current,endAt:0}));toast('Session mise en pause après interruption.');}previous=tick;if(timerValue(anchor.current.timer,tick-anchor.current.at)!==currentSeconds.current)setClock(tick);},250);return()=>clearInterval(interval);},[timer.running,toast]);
  // A restored timer is always paused; closed-app time is never credited.
  useEffect(()=>{try{localStorage.setItem('epidesk-focus',JSON.stringify({...timer,running:false,endAt:0,remaining:seconds}));}catch{/* Workspace persistence remains authoritative for recorded sessions. */}},[timer,seconds]);
  const completedRef=useRef<Timer|null>(null);
  const finishTimer=useCallback(()=>{if(completedRef.current===timer)return;completedRef.current=timer;const minutes=sessionMinutes(timer,currentSeconds.current),natural=timer.mode!=='stopwatch'&&currentSeconds.current===0,settings=dataRef.current.settings;setTimer(t=>({...t,running:false,remaining:t.mode==='stopwatch'?0:t.total,endAt:0}));if(natural&&settings.focusSound)chime(timer.mode==='break');
    if(natural&&settings.notifications&&!document.hasFocus())notify(timer.mode==='break'?'Pause terminée':'Session de focus terminée',timer.mode==='break'?'Prêt pour la prochaine session ?':`${Math.round(minutes).toLocaleString('fr-FR')} min enregistrées.`);
    if(timer.mode!=='break'&&minutes>=1){update(prev=>({...prev,sessions:[...prev.sessions,{id:uid(),projectId:timer.projectId,minutes,at:now()}].slice(-20000)}));toast(`${minutes.toLocaleString('fr-FR')} min enregistrées`);
    if(timer.mode==='focus'&&natural&&settings.autoBreak){const day=localDate(),count=dataRef.current.sessions.filter(s=>localDate(new Date(s.at))===day).length,long=count%settings.longBreakEvery===0,length=(long?settings.longBreakMinutes:settings.breakMinutes)*60;setTimer(t=>({...t,mode:'break',running:true,remaining:length,total:length,endAt:Date.now()+length*1000}));toast(long?'Pause longue lancée':'Pause lancée');}}else if(timer.mode==='break')toast('Pause terminée');else toast('Session trop courte : 1 min minimum');},[timer,update,toast]);
  useEffect(()=>{if(timer.running&&(timer.mode==='stopwatch'?seconds>=TIMER_LIMIT:seconds===0))finishTimer();},[seconds,timer,finishTimer]);
  useEffect(()=>{document.title=timer.running?`${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')} · ${timer.mode==='break'?'Pause':'Focus'} — EpiDesk`:'EpiDesk';},[timer.running,timer.mode,seconds]);
  const [activityError,setActivityError]=useState('');
  const tracking=data.activity.enabled&&(data.settings.trackAlways||timer.running&&timer.mode!=='break');
  // Samples stay in memory and reach the workspace (and the disk) every 30 s, on day change, on save and on stop.
  useEffect(()=>{if(!native||!tracking){setActivityError('');return;}let alive=true,busy=false,polls=0;let previous:{app:string;at:number;day:string}|null=null;const waiting=new Map<string,number>();let waitingDay='';
    const commit=()=>{if(!waiting.size)return;const day=waitingDay,entries=[...waiting];waiting.clear();update(prev=>{const rolled=prev.activity.day!==day,history=rolled&&prev.activity.day&&prev.activity.apps.length?[...prev.activity.history.filter(entry=>entry.day!==prev.activity.day),{day:prev.activity.day,apps:[...prev.activity.apps].sort((a,b)=>b.seconds-a.seconds).slice(0,60)}].slice(-90):prev.activity.history;const apps=rolled?[]:[...prev.activity.apps];for(const [app,elapsed] of entries){const existing=apps.findIndex(a=>a.name===app);if(existing>=0)apps[existing]={name:app,seconds:Math.min(86400,apps[existing].seconds+elapsed)};else if(apps.length<300)apps.push({name:app,seconds:elapsed});}return{...prev,activity:{...prev.activity,day,apps,history}};});};
    const poll=async()=>{if(busy)return;busy=true;try{const sample=await invoke<{app:string|null;idle_seconds:number}>('sample_activity');if(!alive)return;const at=performance.now(),day=localDate();const elapsed=previous?(at-previous.at)/1000:0;
      if(sample.app&&sample.idle_seconds<60&&previous?.app===sample.app&&previous.day===day&&elapsed>0&&elapsed<=15){if(waitingDay&&waitingDay!==day)commit();waitingDay=day;waiting.set(sample.app,(waiting.get(sample.app)||0)+elapsed);}
      previous=sample.app&&sample.idle_seconds<60?{app:sample.app,at,day}:null;setActivityError('');if(++polls%ACTIVITY_COMMIT_POLLS===0)commit();
    }catch(e){if(alive){setActivityError(errorText(e));previous=null;}}finally{busy=false;}};
    void poll();const interval=setInterval(()=>{void poll();},5000);window.addEventListener('epidesk:flush-editors',commit);return()=>{alive=false;clearInterval(interval);window.removeEventListener('epidesk:flush-editors',commit);commit();};
  },[tracking,update]);
  const value=useMemo<StoreValue>(()=>({data,update,current,ready,loadError,saveError,toast,timer,setTimer,finishTimer,activityError,retrySave,flush,recover}),[data,update,current,ready,loadError,saveError,toast,timer,finishTimer,activityError,retrySave,flush,recover]);
  const status=useMemo(()=>({saving,toasts,dismissToast}),[saving,toasts,dismissToast]);
  return <Context.Provider value={value}><StatusContext.Provider value={status}><SecondsContext.Provider value={seconds}>{children}</SecondsContext.Provider></StatusContext.Provider></Context.Provider>;
}
export function useStore(){const value=useContext(Context);if(!value)throw new Error('Store absent');return value;}
/** Remaining (or elapsed) seconds of the focus timer: changes once per second while it runs. */
export function useSeconds(){return useContext(SecondsContext);}
/** Saving indicator and toasts, kept apart from the workspace. */
export function useStatus(){return useContext(StatusContext);}
