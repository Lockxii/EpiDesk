import {createContext,useContext,useEffect,useMemo,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {errorText,native} from './bridge';
import {localDate} from './model';
import type {Workspace} from './model';

type Activity=Workspace['activity'];
type Apps=Activity['apps'];
type Sample={app:string|null;idle_seconds:number};
type Reading={app:string;at:number};
const empty:Apps=[];
const unavailable='Disponible dans l’application de bureau.';
const context=createContext({apps:empty,activeApp:null as string|null,tracking:false,available:false,reason:'',flushPending:()=>{}});
export const useActivity=()=>useContext(context);

// Credit the application observed at the start of the interval, including a switch to another app.
function observedSeconds(previous:Reading,at:number,idleSeconds:number){
  const elapsed=(at-previous.at)/1000;
  if(elapsed<=0||elapsed>15)return 0;
  return Math.max(0,elapsed-Math.max(0,idleSeconds-60));
}

function mergeApps(apps:Apps,extra:Map<string,number>):Apps{
  if(!extra.size)return apps;
  const totals=new Map(apps.map(app=>[app.name,app.seconds]));
  for(const [name,duration] of extra){
    if(totals.has(name)||totals.size<300)totals.set(name,Math.min(86400,(totals.get(name)??0)+duration));
  }
  return [...totals].map(([name,seconds])=>({name,seconds}));
}

export function ActivityProvider({activity,requested,update,children}:{activity:Activity;requested:boolean;update:(change:(d:Workspace)=>Workspace)=>void;children:ReactNode}){
  const [capability,setCapability]=useState({available:false,reason:native?'Vérification du système…':unavailable});
  useEffect(()=>{
    if(!native)return;
    let alive=true;
    void invoke<typeof capability>('activity_capability').then(result=>{if(alive)setCapability(result);}).catch(e=>{if(alive)setCapability({available:false,reason:errorText(e)});});
    return()=>{alive=false;};
  },[]);
  const enabled=requested&&capability.available;
  const [live,setLive]=useState({app:null as string|null,idle:false,error:'',day:'',pending:new Map<string,number>()});
  const commitNow=useRef<()=>void>(()=>{});
  useEffect(()=>{
    if(!enabled)return;
    let alive=true,lastRead=0,lastCommit=performance.now(),previous:Reading|null=null,pending=new Map<string,number>(),day=localDate();
    const commit=()=>{
      if(!pending.size)return;
      const additions=pending,date=day;
      pending=new Map();
      update(d=>{
        const current=d.activity,rollover=date!==current.day;
        const history=rollover&&current.day&&current.apps.length
          ?[...current.history.filter(entry=>entry.day!==current.day),{day:current.day,apps:[...current.apps].sort((a,b)=>b.seconds-a.seconds).slice(0,60)}].slice(-90)
          :current.history;
        return {...d,activity:{...current,day:date,apps:mergeApps(rollover?empty:current.apps,additions),history}};
      });
    };
    const account=(at:number,idleSeconds:number)=>{
      if(!previous)return;
      const elapsed=observedSeconds(previous,at,idleSeconds);
      if(elapsed)pending.set(previous.app,(pending.get(previous.app)??0)+elapsed);
    };
    const flushPending=()=>{
      commit();
      setLive(state=>state.pending.size?{...state,pending:new Map()}:state);
    };
    const poll=async()=>{
      try{
        const sample=await invoke<Sample>('sample_activity');
        if(!alive)return;
        const at=performance.now(),today=localDate(),idle=sample.idle_seconds>=60;
        if(lastRead&&at-lastRead<=15_000)window.dispatchEvent(new Event('epidesk:focus-tick'));
        lastRead=at;
        account(at,sample.idle_seconds);
        if(today!==day||at-lastCommit>=30_000){commit();day=today;lastCommit=at;}
        const app=idle?null:sample.app;
        previous=app?{app,at}:null;
        setLive({app,idle,error:'',day,pending:new Map(pending)});
      }catch(e){
        previous=null;lastRead=0;
        if(alive)setLive(state=>({...state,app:null,idle:false,error:errorText(e)}));
      }
    };
    commitNow.current=flushPending;
    void (async()=>{
      while(alive){
        await poll();
        if(!alive)break;
        try{await invoke('wait_activity_poll');}
        catch(e){if(alive)setLive(state=>({...state,error:errorText(e)}));break;}
      }
    })();
    window.addEventListener('epidesk:flush-editors',flushPending);
    return()=>{
      alive=false;window.removeEventListener('epidesk:flush-editors',flushPending);
      account(performance.now(),0);commit();commitNow.current=()=>{};
      setLive({app:null,idle:false,error:'',day:'',pending:new Map()});
    };
  },[enabled,update]);
  const today=localDate(),base=activity.day===today?activity.apps:empty;
  const apps=useMemo(()=>enabled&&live.day===today?mergeApps(base,live.pending):base,[enabled,live.day,live.pending,today,base]);
  const value=useMemo(()=>({apps,activeApp:enabled?live.app:null,tracking:enabled&&!live.error,available:capability.available,
    reason:capability.reason||(enabled?(live.error||(live.idle?'En attente d’activité.':'')):''),
    flushPending:()=>commitNow.current()}),[apps,enabled,live.app,live.error,live.idle,capability]);
  return <context.Provider value={value}>{children}</context.Provider>;
}
