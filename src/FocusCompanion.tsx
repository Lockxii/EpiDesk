import { useEffect,useLayoutEffect,useMemo,useRef,useState } from 'react';
import type { CSSProperties,PointerEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { emitTo,listen } from '@tauri-apps/api/event';
import { Pause,Play,Square,ChevronDown,ChevronUp,X,Plus,Trash2,Check,Trophy,GripVertical,PanelRightClose } from 'lucide-react';
import { FocusWidgetPreview } from './FocusWidgetPreview';
import { useSeconds,useStore } from './store';
import { native,errorText } from './bridge';
import { now,uid } from './model';
import { focusBonus,focusMilestones,focusElapsed,startTimer } from './focus-timing';
import { useActivity } from './activity-tracking';
import { FOCUS_TASKS,focusCommand } from './focus-widget-state';
import { playFocusSound } from './focus-sounds';
import type { FocusCommand,FocusSnapshot } from './focus-widget-state';

export const openFocusCompanion=()=>window.dispatchEvent(new Event('epidesk:open-focus-widget'));
const clock=(seconds:number)=>`${String(Math.floor(seconds/3600)).padStart(1,'0')}:${String(Math.floor(seconds/60)%60).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;

/** The main window owns all writes. The companion receives a small snapshot, never a second Store. */
export function FocusCompanion(){
  const {data,current,update,timer,setTimer,finishTimer,focusReward,extendFocus,toast}=useStore(),seconds=useSeconds();
  const [visible,setVisible]=useState(false);
  const activity=useActivity();
  const apps=useMemo(()=>[...activity.apps].sort((a,b)=>b.seconds-a.seconds).slice(0,8),[activity.apps]);
  const trackingReason=activity.reason||(activity.tracking?'':!data.activity.enabled?'Suivi désactivé dans Focus.':timer.started&&!timer.running?'Suivi en pause.':'Le suivi démarre avec le focus.');
  const theme=data.settings.theme==='system'?(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):data.settings.theme;
  const details=useMemo(()=>({timer,project:data.projects.find(p=>p.id===timer.projectId)?.name||'Session libre',theme,accent:data.settings.accent,reduceMotion:data.settings.reduceMotion,
    tasks:data.checklists.find(c=>c.id===FOCUS_TASKS)?.items??[],apps,tracking:activity.tracking,trackingReason,activeApp:activity.activeApp??'',reward:focusReward}),
    [timer,data.projects,data.checklists,theme,data.settings.accent,data.settings.reduceMotion,apps,activity.tracking,trackingReason,activity.activeApp,focusReward]);
  const snapshot:FocusSnapshot={...details,seconds};
  const latest=useRef(snapshot);latest.current=snapshot;
  const command=(input:unknown)=>{
    const parsed=focusCommand.safeParse(input);if(!parsed.success)return;
    const action=parsed.data;
    if(action.type==='ready'){setVisible(true);if(native)void emitTo('focus-widget','focus-widget:state',latest.current);return;}
    if(action.type==='close'){setVisible(false);if(native)void invoke('close_focus_widget').catch(e=>toast(errorText(e),true));return;}
    if(action.type==='pause'){if(timer.running)setTimer(t=>({...t,running:false,remaining:seconds,endAt:0}));return;}
    if(action.type==='start'){if(!timer.running)setTimer(startTimer);return;}
    if(action.type==='stop'){if(timer.running||timer.started||focusElapsed(timer,seconds)>0)finishTimer();return;}
    if(action.type==='extend'){extendFocus();return;}
    if(action.type==='add-task'){
      const workspace=current(),list=workspace.checklists.find(c=>c.id===FOCUS_TASKS);
      if((list?.items.length??0)>=100||!list&&workspace.checklists.length>=500){toast('Limite de tâches atteinte.',true);return;}
      const item={id:uid(),text:action.text,done:false};
      if(workspace.settings.focusSound)playFocusSound('task');
      update(d=>({...d,checklists:list?d.checklists.map(c=>c.id===FOCUS_TASKS?{...c,items:[...c.items,item]}:c):[...d.checklists,{id:FOCUS_TASKS,title:'Tâches de focus',items:[item],projectId:'',remindAt:'',notified:false,createdAt:now(),source:'manual'}]}));return;
    }
    if(!('id' in action))return;
    const previous=current().checklists.find(c=>c.id===FOCUS_TASKS)?.items.find(i=>i.id===action.id);if(!previous)return;
    if(action.type==='toggle-task'&&!previous.done&&current().settings.focusSound)playFocusSound('done');
    update(d=>({...d,checklists:d.checklists.map(c=>c.id!==FOCUS_TASKS?c:{...c,items:action.type==='delete-task'?c.items.filter(i=>i.id!==action.id):c.items.map(i=>i.id===action.id?{...i,done:!i.done}:i)})}));
    if(action.type==='delete-task')toast('Tâche supprimée',false,{label:'Annuler',run:()=>update(d=>({...d,checklists:d.checklists.map(c=>c.id===FOCUS_TASKS&&!c.items.some(i=>i.id===previous.id)&&c.items.length<100?{...c,items:[...c.items,previous]}:c)}))});
  };
  const handler=useRef(command);handler.current=command;
  useEffect(()=>{
    let opening=false;
    const open=()=>{
      if(opening)return;
      setVisible(true);
      if(native){opening=true;void invoke('open_focus_widget').catch(e=>{setVisible(false);toast(errorText(e),true);}).finally(()=>{opening=false;});}
    };
    window.addEventListener('epidesk:open-focus-widget',open);
    let off:(()=>void)|undefined,disposed=false;
    if(native)void listen('focus-widget:command',event=>handler.current(event.payload)).then(fn=>{if(disposed)fn();else off=fn;}).catch(e=>toast(errorText(e),true));
    return()=>{disposed=true;off?.();window.removeEventListener('epidesk:open-focus-widget',open);};
  },[toast]);
  const wasRunning=useRef(timer.running);
  useEffect(()=>{if(native&&!visible&&timer.running&&!wasRunning.current&&timer.mode!=='break'&&focusElapsed(timer,timer.remaining)===0)openFocusCompanion();wasRunning.current=timer.running;},[timer,visible]);
  const lastDetails=useRef<typeof details|null>(null);
  useEffect(()=>{
    if(!native||!visible){lastDetails.current=null;return;}
    const payload=lastDetails.current===details?{seconds}:latest.current;
    lastDetails.current=details;
    void emitTo('focus-widget','focus-widget:state',payload).catch(()=>{lastDetails.current=null;});
  },[visible,details,seconds]);
  return native?null:<FocusWidgetPreview visible={visible}><FocusWidgetView state={snapshot} send={command}/></FocusWidgetPreview>;
}

export function FocusWidgetWindow(){
  const [state,setState]=useState<FocusSnapshot|null>(null),[error,setError]=useState('');
  const send=(command:FocusCommand)=>{void emitTo('main','focus-widget:command',command).catch(e=>setError(errorText(e)));};
  useEffect(()=>{
    document.documentElement.dataset.focusWidget='true';
    let off:(()=>void)|undefined,disposed=false;
    void listen<FocusSnapshot|Pick<FocusSnapshot,'seconds'>>('focus-widget:state',({payload})=>{
      if('timer' in payload)setState(payload);
      else setState(old=>old&&old.seconds!==payload.seconds?{...old,seconds:payload.seconds}:old);
    }).then(fn=>{if(disposed){fn();return;}off=fn;send({type:'ready'});}).catch(e=>setError(errorText(e)));
    return()=>{disposed=true;off?.();};
  },[]);
  useLayoutEffect(()=>{if(state){document.documentElement.dataset.theme=state.theme;document.documentElement.dataset.motion=state.reduceMotion?'reduce':'normal';document.documentElement.style.setProperty('--brand',state.accent);}},[state?.theme,state?.accent,state?.reduceMotion]);
  return state?<FocusWidgetView state={state} send={send}/>:error?<div className="focus-widget-loading" role="alert">{error}</div>:null;
}

type WidgetMode='compact'|'expanded'|'bubble';
const shortClock=(value:number)=>clock(value).replace(/^0+:/,'');
const appTime=(value:number)=>value>0&&value<1?'< 1 s':value<60?`${Math.floor(value)} s`:value<3600?`${Math.floor(value/60)} min`:`${Math.floor(value/3600)} h ${String(Math.floor(value%3600/60)).padStart(2,'0')}`;
function FocusWidgetView({state,send}:{state:FocusSnapshot;send:(command:FocusCommand)=>void}){
  const [mode,setMode]=useState<WidgetMode>('compact'),[tab,setTab]=useState<'session'|'tasks'|'apps'>('session'),[draft,setDraft]=useState(''),[error,setError]=useState('');
  const root=useRef<HTMLElement>(null),resizing=useRef(false),focusTrigger=useRef(false);
  const drag=useRef<{id:number;busy:boolean;moved:boolean;ended:boolean}|null>(null);
  // Coalesce movement across the desktop bridge. Release always applies the final cursor position.
  const flushDrag=async()=>{
    const gesture=drag.current;
    if(!gesture||gesture.busy)return;
    gesture.busy=true;
    try{
      while(gesture.moved&&!gesture.ended){
        gesture.moved=false;
        await invoke('drag_focus_widget',{phase:'move'});
      }
      if(gesture.ended){
        await invoke('drag_focus_widget',{phase:'end'});
        drag.current=null;
      }
    }catch(e){drag.current=null;setError(errorText(e));}
    finally{gesture.busy=false;}
  };
  const beginDrag=(e:PointerEvent<HTMLDivElement>)=>{
    if(!native||drag.current||!e.isPrimary||e.button!==0||(e.target as Element).closest('button'))return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const gesture={id:e.pointerId,busy:true,moved:false,ended:false};
    drag.current=gesture;
    void invoke('drag_focus_widget',{phase:'start',grab:{x:e.clientX,y:e.clientY}}).then(()=>{
      gesture.busy=false;
      void flushDrag();
    }).catch(err=>{drag.current=null;setError(errorText(err));});
  };
  const updateDrag=(e:PointerEvent<HTMLDivElement>,end=false)=>{
    const gesture=drag.current;
    if(gesture?.id!==e.pointerId||gesture.ended)return;
    gesture.ended=end;
    gesture.moved=true;
    void flushDrag();
  };
  const [origin,setOrigin]=useState<CSSProperties>();
  useEffect(()=>{
    if(!native)return;
    let off:(()=>void)|undefined,disposed=false;
    void listen<{mode:WidgetMode;originX:number;originY:number}>('focus-widget:expanded',({payload})=>{
      setOrigin({'--widget-origin-x':`${payload.originX}px`,'--widget-origin-y':`${payload.originY}px`} as CSSProperties);
      resizing.current=false;setMode(payload.mode);
    }).then(fn=>{
      if(disposed){fn();return;}off=fn;
      // The transparent desktop window is shown only once the first snapshot has rendered.
      return invoke('show_focus_widget');
    }).catch(e=>setError(errorText(e)));
    return()=>{disposed=true;off?.();};
  },[]);
  useLayoutEffect(()=>{
    if(focusTrigger.current){focusTrigger.current=false;root.current?.querySelector<HTMLButtonElement>('[data-mode-button]')?.focus({preventScroll:true});}
  },[mode]);
  const resize=(value:WidgetMode,keyboard:boolean)=>{
    if(value===mode||resizing.current)return;focusTrigger.current=keyboard;
    if(!native){setMode(value);return;}
    resizing.current=true;
    void invoke('resize_focus_widget',{mode:value}).catch(e=>{resizing.current=false;setError(errorText(e));});
  };
  const {timer,seconds}=state,elapsed=focusElapsed(timer,seconds),minutes=elapsed/60,next=focusMilestones.find(step=>minutes<step.minutes);
  const active=timer.running||!!timer.started||elapsed>0,suspended=active&&!timer.running,expanded=mode==='expanded';
  const shown=shortClock(timer.mode==='break'?seconds:elapsed);
  const stages=timer.extension?[{minutes:15,xp:10}]:focusMilestones,until=Math.max(0,(timer.extension?15:next?.minutes??0)*60-elapsed);
  const status=timer.mode==='break'?'Temps de pause':timer.running?'En concentration':suspended?'En pause':state.reward?'Session terminée':'Prêt à commencer';
  const playLabel=timer.running?'Mettre le focus en pause':suspended?'Reprendre le focus':'Démarrer le focus';
  const pause=()=>send({type:timer.running?'pause':'start'});
  const play=<button aria-label={playLabel} title={playLabel} onClick={pause} className="focus-widget-play">{timer.running?<Pause size={14}/>:<Play size={14}/>}</button>;
  const stop=<button className="focus-widget-stop" aria-label="Terminer le focus" title="Terminer la session" onClick={()=>send({type:'stop'})}><Square size={10}/>Terminer</button>;
  return <section ref={root} className={`focus-widget ${mode}`} style={origin} data-running={timer.running} data-suspended={suspended} aria-label="Widget de focus">
    {mode==='bubble'?<button className="focus-widget-bubble" data-mode-button aria-label="Ouvrir le widget de focus" title={`${status} · ${shown} · Ouvrir le widget`} onClick={e=>resize('compact',e.detail===0)}><img src="/app-icon.svg" draggable={false} alt="EpiDesk"/><i aria-hidden="true"/></button>:<>
    <div className="focus-widget-bar" onPointerDown={beginDrag} onPointerMove={e=>updateDrag(e)} onPointerUp={e=>updateDrag(e,true)} onPointerCancel={e=>updateDrag(e,true)} onLostPointerCapture={e=>updateDrag(e,true)}>
      <div className="focus-widget-drag" title="Faire glisser pour déplacer le widget"><img src="/app-icon.svg" draggable={false} alt="EpiDesk"/>{expanded?<strong>EpiDesk</strong>:<span className="focus-widget-clock">{shown}</span>}<GripVertical className="focus-widget-grip" aria-hidden="true" size={12}/></div>
      {!expanded&&<>{play}{suspended&&stop}</>}
      {(expanded||timer.running)&&<button aria-label="Réduire en bulle" title="Réduire en bulle sur le bord de l’écran" onClick={e=>resize('bubble',e.detail===0)}><PanelRightClose size={14}/></button>}
      <button data-mode-button aria-label={expanded?'Réduire le widget':'Développer le widget'} title={expanded?'Réduire':'Développer'} aria-expanded={expanded} onClick={e=>resize(expanded?'compact':'expanded',e.detail===0)}>{expanded?<ChevronUp size={14}/>:<ChevronDown size={14}/>}</button>
      {expanded&&<button aria-label="Masquer le widget" title="Masquer" onClick={()=>send({type:'close'})}><X size={14}/></button>}
    </div>
    {expanded&&<div className="focus-widget-body">
      <div className="focus-widget-heading"><span>{status}</span><strong title={state.project}>{state.project}</strong></div>
      <div className="focus-widget-hero"><div className="focus-widget-time"><span className="focus-widget-clock">{shown}</span><small>{timer.mode==='break'?'Pause restante':'Temps de focus'}</small></div><div className="focus-widget-actions">{play}{active&&stop}</div></div>
      <div className="focus-widget-tabs" role="tablist" aria-label="Suivi de focus">{(['session','tasks','apps'] as const).map(value=><button role="tab" key={value} aria-selected={tab===value} onClick={()=>setTab(value)}>{value==='session'?'Session':value==='tasks'?`Tâches${state.tasks.length?` · ${state.tasks.filter(t=>!t.done).length}`:''}`:'Applications'}</button>)}</div>
      <div role="tabpanel" className="focus-widget-panel" aria-label={tab==='tasks'?'Tâches de focus':tab==='apps'?'Applications suivies':'Session de focus'}>
        {tab==='session'&&<>
          {state.reward?<div className="focus-widget-reward"><Trophy size={26}/><strong>+{state.reward.xp} XP gagnés</strong><span>{state.reward.minutes.toLocaleString('fr-FR')} min de concentration enregistrées</span>{state.reward.extend&&<button onClick={()=>send({type:'extend'})}><Plus size={16}/>Encore 15 min · +40 XP</button>}</div>:<div className="focus-widget-journey">
            <div className="focus-widget-gain"><span><Trophy size={14}/>Gain actuel</span><strong>{timer.mode==='break'?0:Math.floor(minutes*2)+focusBonus(minutes,!!timer.extension)} <small>XP</small></strong></div>
            {timer.mode==='break'?<p>Le temps de pause ne rapporte pas d’XP.</p>:<>
              <div className="focus-widget-target"><small>{timer.extension?'Bonus de prolongation':next?'Prochain palier':'Paliers de concentration'}</small><strong>{until>0?`Encore ${until<60?Math.ceil(until)+' s':Math.ceil(until/60)+' min'}`:timer.extension?'Bonus atteint':'3 sur 3 atteints'}</strong></div>
              <div className="focus-widget-axis">{stages.map((step,i)=>{const start=stages[i-1]?.minutes??0,done=minutes>=step.minutes,upNext=!done&&minutes>=start;return <div key={step.minutes} data-next={upNext} data-done={done}><progress max={step.minutes-start} value={Math.min(step.minutes-start,Math.max(0,minutes-start))} aria-label={`Progression vers ${step.minutes} minutes`}/><b>{done&&<Check size={11}/>} {step.minutes} min</b><small>+{step.xp} XP</small></div>;})}</div>
              <p className="focus-widget-tip">2 XP par minute de focus, plus les bonus de palier.</p>
            </>}
          </div>}
        </>}
        {tab==='tasks'&&<><div className="focus-widget-tasks">{!state.tasks.length&&<p>Note une petite étape pour cette session.</p>}{state.tasks.map(task=><div key={task.id}><label><input type="checkbox" checked={task.done} onChange={()=>send({type:'toggle-task',id:task.id})}/><span className={task.done?'done':''}>{task.text}</span></label><button aria-label={`Supprimer ${task.text}`} onClick={()=>send({type:'delete-task',id:task.id})}><Trash2 size={14}/></button></div>)}</div><form className="focus-widget-add" onSubmit={e=>{e.preventDefault();if(draft.trim()){send({type:'add-task',text:draft.trim()});setDraft('');}}}><input aria-label="Nouvelle tâche de focus" placeholder="Une chose à terminer…" value={draft} maxLength={300} onChange={e=>setDraft(e.target.value)}/><button disabled={!draft.trim()||state.tasks.length>=100} aria-label="Ajouter la tâche de focus"><Plus size={17}/></button></form><p className="focus-widget-tip">Retrouve ces tâches dans Rappels.</p></>}
        {tab==='apps'&&<>{state.tracking&&state.activeApp?<div className="focus-widget-live-app"><small>Application active</small><strong title={state.activeApp}>{state.activeApp}</strong></div>:<p className="focus-widget-tracking">{state.trackingReason||(state.tracking?'Recherche de l’application active…':'Suivi désactivé')}</p>}{state.apps.length>0&&<small className="focus-widget-tip">Temps par application aujourd’hui</small>}{state.apps.map(app=><div className="focus-widget-app" data-foreground={state.tracking&&state.activeApp===app.name} key={app.name}><span>{app.name}</span><strong>{appTime(app.seconds)}</strong></div>)}{!state.apps.length&&<p className="focus-widget-tip">Aucune durée enregistrée aujourd’hui.</p>}</>}
      </div>
    </div>}</>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
