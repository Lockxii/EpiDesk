import { createContext,useContext,useState,useEffect,useRef,useCallback } from 'react';
import type { ReactNode } from 'react';
import { initialWorkspace,now,uid,localDate } from './model';
import type { Workspace } from './model';
import { loadData,persistData,errorText,native } from './bridge';
import { invoke } from '@tauri-apps/api/core';
import { timerValue,sessionMinutes,restoreTimer,TIMER_LIMIT } from './focus-timing';
import type { Timer } from './focus-timing';
import { fontFamily,loadFont } from './fonts';

type Setter = (change:Workspace|((prev:Workspace)=>Workspace))=>void;
type Toast = {id:number,text:string,error:boolean};
// Short local chime: no audio file, no network.
function chime(soft=false){try{const Audio=window.AudioContext||(window as unknown as {webkitAudioContext?:typeof AudioContext}).webkitAudioContext;if(!Audio)return;const context=new Audio();(soft?[659.25,523.25]:[523.25,659.25,783.99]).forEach((frequency,index)=>{const oscillator=context.createOscillator(),gain=context.createGain(),at=context.currentTime+index*.16;oscillator.type='sine';oscillator.frequency.value=frequency;gain.gain.setValueAtTime(0,at);gain.gain.linearRampToValueAtTime(.16,at+.02);gain.gain.exponentialRampToValueAtTime(.001,at+.55);oscillator.connect(gain).connect(context.destination);oscillator.start(at);oscillator.stop(at+.6);});setTimeout(()=>{void context.close();},1600);}catch{/* Le son reste facultatif. */}}
const Context=createContext<{
  data:Workspace;update:Setter;ready:boolean;loadError:string;saveError:string;saving:boolean;
  toast:(message:string,error?:boolean)=>void;toasts:Toast[];
  timer:Timer;setTimer:React.Dispatch<React.SetStateAction<Timer>>;seconds:number;
  finishTimer:()=>void;activityError:string;
  retrySave:()=>void;flush:()=>Promise<void>;recover:(data:Workspace)=>Promise<void>;
}|null>(null);
export function Store({children}:{children:ReactNode}) {
  const [data,setData]=useState<Workspace>(initialWorkspace);
  const [ready,setReady]=useState(false),[loadError,setLoadError]=useState(''),[saveError,setSaveError]=useState(''),[saving,setSaving]=useState(false);
  const [toasts,setToasts]=useState<Toast[]>([]);
  const dataRef=useRef(data),dirty=useRef(false),flushingEditors=useRef(false),queue=useRef(Promise.resolve()),pending=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const toast=useCallback((text:string,error=false)=>{const id=Date.now()+Math.random();setToasts(x=>[...x.slice(-2),{id,text,error}]);setTimeout(()=>setToasts(x=>x.filter(t=>t.id!==id)),error?9000:3500);},[]);
  const flush=useCallback(async()=>{
    // Editors answer this event by committing their draft and calling flush() again: never re-dispatch from inside it.
    if(!flushingEditors.current){flushingEditors.current=true;try{window.dispatchEvent(new Event('epidesk:flush-editors'));}finally{flushingEditors.current=false;}}
    clearTimeout(pending.current);
    if(!dirty.current) {await queue.current;return;}
    dirty.current=false;const snapshot=dataRef.current;setSaving(true);
    const task=queue.current.catch(()=>{}).then(()=>persistData(snapshot));queue.current=task;
    try {await task;setSaveError('');} catch(e){dirty.current=true;setSaveError(errorText(e));throw e;} finally {if(queue.current===task)setSaving(false);}
  },[]);
  const update=useCallback<Setter>((change)=>{const next=typeof change==='function'?change(dataRef.current):change;dataRef.current=next;setData(next);dirty.current=true;clearTimeout(pending.current);pending.current=setTimeout(()=>{void flush().catch(()=>{});},300);},[flush]);
  const recover=useCallback(async(value:Workspace)=>{await persistData(value);dataRef.current=value;setData(value);dirty.current=false;setLoadError('');setReady(true);},[]);
  useEffect(()=>{let alive=true;loadData().then(value=>{if(!alive)return;if(value){dataRef.current=value;setData(value);}setReady(true);}).catch(e=>{if(alive)setLoadError(errorText(e));});return()=>{alive=false;};},[]);
  useEffect(()=>{const visibility=()=>{if(document.visibilityState==='hidden')void flush().catch(()=>{});};const before=(e:BeforeUnloadEvent)=>{if(dirty.current){void flush().catch(()=>{});e.preventDefault();}};document.addEventListener('visibilitychange',visibility);window.addEventListener('beforeunload',before);return()=>{document.removeEventListener('visibilitychange',visibility);window.removeEventListener('beforeunload',before);};},[flush]);
  useEffect(()=>{const media=matchMedia('(prefers-color-scheme: light)');const apply=()=>{document.documentElement.dataset.theme=data.settings.theme==='system'?(media.matches?'light':'dark'):data.settings.theme;document.documentElement.dataset.motion=data.settings.reduceMotion?'reduce':'normal';document.documentElement.dataset.radius=data.settings.radius;document.documentElement.style.setProperty('--brand',data.settings.accent);};apply();media.addEventListener('change',apply);return()=>media.removeEventListener('change',apply);},[data.settings.theme,data.settings.reduceMotion,data.settings.radius,data.settings.accent]);
  // Fonts and reading preferences: only the chosen font files are fetched.
  useEffect(()=>{const root=document.documentElement,{font,notesFont,density,notesSize,notesWidth}=data.settings;void loadFont(font);if(notesFont!=='same')void loadFont(notesFont);root.style.setProperty('--font-ui',fontFamily(font));root.style.setProperty('--font-notes',notesFont==='same'?fontFamily(font):fontFamily(notesFont));if(font==='poppins')delete root.dataset.font;else root.dataset.font=font;root.dataset.density=density;root.dataset.notesSize=notesSize;root.dataset.notesWidth=notesWidth;},[data.settings.font,data.settings.notesFont,data.settings.density,data.settings.notesSize,data.settings.notesWidth]);
  const restoredTimer=useRef(false);
  const [timer,setTimer]=useState<Timer>(()=>{try{const restored=restoreTimer(JSON.parse(localStorage.getItem('epidesk-focus')||'null'));if(restored){restoredTimer.current=true;return restored;}}catch{/* Invalid interrupted snapshot: start clean. */}return{running:false,endAt:0,remaining:25*60,total:25*60,mode:'focus',projectId:''};});
  useEffect(()=>{if(!ready)return;if(restoredTimer.current){restoredTimer.current=false;return;}setTimer(t=>!t.running&&t.mode==='focus'&&t.remaining===t.total?{...t,remaining:data.settings.focusMinutes*60,total:data.settings.focusMinutes*60}:t);},[data.settings.focusMinutes,ready]);
  // Promethee's sessionTicker uses a monotonic anchor. Intervals repaint; they never own elapsed time.
  const [clock,setClock]=useState(performance.now());
  const anchor=useRef({timer,at:performance.now()});
  if(anchor.current.timer!==timer)anchor.current={timer,at:performance.now()};
  const seconds=timer.running?timerValue(timer,clock-anchor.current.at):timer.remaining;
  const currentSeconds=useRef(seconds);currentSeconds.current=seconds;
  useEffect(()=>{if(!timer.running)return;let previous=performance.now();const interval=setInterval(()=>{const tick=performance.now();if(tick-previous>30000){setTimer(t=>({...t,running:false,remaining:currentSeconds.current,endAt:0}));toast('Session mise en pause après interruption.');}previous=tick;setClock(tick);},250);return()=>clearInterval(interval);},[timer.running,toast]);
  // A restored timer is always paused; closed-app time is never credited.
  useEffect(()=>{try{localStorage.setItem('epidesk-focus',JSON.stringify({...timer,running:false,endAt:0,remaining:seconds}));}catch{/* Workspace persistence remains authoritative for recorded sessions. */}},[timer,seconds]);
  const completedRef=useRef<Timer|null>(null);
  const finishTimer=useCallback(()=>{if(completedRef.current===timer)return;completedRef.current=timer;const minutes=sessionMinutes(timer,currentSeconds.current),natural=timer.mode!=='stopwatch'&&currentSeconds.current===0,settings=dataRef.current.settings;setTimer(t=>({...t,running:false,remaining:t.mode==='stopwatch'?0:t.total,endAt:0}));if(natural&&settings.focusSound)chime(timer.mode==='break');if(timer.mode!=='break'&&minutes>=1){update(prev=>({...prev,sessions:[...prev.sessions,{id:uid(),projectId:timer.projectId,minutes,at:now()}].slice(-20000)}));toast(`${minutes.toLocaleString('fr-FR')} min enregistrées`);
    if(timer.mode==='focus'&&natural&&settings.autoBreak){const day=localDate(),count=dataRef.current.sessions.filter(s=>localDate(new Date(s.at))===day).length,long=count%settings.longBreakEvery===0,length=(long?settings.longBreakMinutes:settings.breakMinutes)*60;setTimer(t=>({...t,mode:'break',running:true,remaining:length,total:length,endAt:Date.now()+length*1000}));toast(long?'Pause longue lancée':'Pause lancée');}}else if(timer.mode==='break')toast('Pause terminée');else toast('Session trop courte : 1 min minimum');},[timer,update,toast]);
  useEffect(()=>{if(timer.running&&(timer.mode==='stopwatch'?seconds>=TIMER_LIMIT:seconds===0))finishTimer();},[seconds,timer,finishTimer]);
  useEffect(()=>{document.title=timer.running?`${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')} · ${timer.mode==='break'?'Pause':'Focus'} — EpiDesk`:'EpiDesk';},[timer.running,timer.mode,seconds]);
  const [activityError,setActivityError]=useState('');
  const tracking=data.activity.enabled&&(data.settings.trackAlways||timer.running&&timer.mode!=='break');
  useEffect(()=>{if(!native||!tracking){setActivityError('');return;}let alive=true,busy=false;let previous:{app:string;at:number;day:string}|null=null;
    const poll=async()=>{if(busy)return;busy=true;try{const sample=await invoke<{app:string|null;idle_seconds:number}>('sample_activity');if(!alive)return;const at=performance.now(),day=localDate();const elapsed=previous?(at-previous.at)/1000:0;
      if(sample.app&&sample.idle_seconds<60&&previous?.app===sample.app&&previous.day===day&&elapsed>0&&elapsed<=15){const app=sample.app;update(prev=>{const rolled=prev.activity.day!==day,history=rolled&&prev.activity.day&&prev.activity.apps.length?[...prev.activity.history.filter(entry=>entry.day!==prev.activity.day),{day:prev.activity.day,apps:[...prev.activity.apps].sort((a,b)=>b.seconds-a.seconds).slice(0,60)}].slice(-90):prev.activity.history;const apps=rolled?[]:[...prev.activity.apps];const existing=apps.findIndex(a=>a.name===app);if(existing>=0)apps[existing]={name:app,seconds:Math.min(86400,apps[existing].seconds+elapsed)};else if(apps.length<300)apps.push({name:app,seconds:elapsed});return{...prev,activity:{...prev.activity,day,apps,history}};});}
      previous=sample.app&&sample.idle_seconds<60?{app:sample.app,at,day}:null;setActivityError('');
    }catch(e){if(alive){setActivityError(errorText(e));previous=null;}}finally{busy=false;}};
    void poll();const interval=setInterval(()=>{void poll();},5000);return()=>{alive=false;clearInterval(interval);};
  },[tracking,update]);
  return <Context.Provider value={{data,update,ready,loadError,saveError,saving,toast,toasts,timer,setTimer,seconds,finishTimer,activityError,retrySave:()=>{void flush().catch(()=>{});},flush,recover}}>{children}</Context.Provider>;
}
export function useStore(){const value=useContext(Context);if(!value)throw new Error('Store absent');return value;}
