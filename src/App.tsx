import { useState,useEffect,useLayoutEffect,useMemo,useRef } from 'react';
import type { ComponentType } from 'react';
import { LayoutDashboard,FolderKanban,Ticket,CalendarDays,StickyNote,Sparkles,Timer,Link2,Settings2,Search,Plus,Check,AlertCircle,Loader2,Trophy,Sun,Moon,PanelLeftClose,PanelLeftOpen,MessageSquare,MessagesSquare,BellRing,ListChecks } from 'lucide-react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useStore,useSeconds,useStatus } from './store';
import { native,errorText,openLink,importData } from './bridge';
import type { Page } from './model';
import {ticketDone,readableDate,localDate,describeMoment} from './model';
import { Avatar,Button,IconButton,Modal,ProjectIcon } from './ui';
import type { Editor } from './Editors';
import { DashboardV2 } from './DashboardV2';
import { noteText } from './rich-note';
import { useReminders } from './reminders';
import { onAgentAction } from './agent-actions';
// Every page but the home is its own chunk: fetched on first visit, warmed up right after start.
// No Suspense here: navigation waits for the chunk itself, so there is no fallback frame and no timer in the way.
function onDemand<P extends object>(loader:()=>Promise<ComponentType<P>>){
  let Loaded:ComponentType<P>|null=null,task:Promise<void>|null=null;
  const ensure=()=>task??=loader().then(component=>{Loaded=component;},()=>{task=null;});
  function OnDemand(props:P){const [,refresh]=useState(0);useEffect(()=>{if(!Loaded)void ensure().then(()=>refresh(n=>n+1));},[]);return Loaded?<Loaded {...props}/>:null;}
  return Object.assign(OnDemand,{ensure});
}
const Projects=onDemand(()=>import('./CorePages').then(m=>m.Projects)),TicketsV2=onDemand(()=>import('./TicketsV2').then(m=>m.TicketsV2)),AgendaV3=onDemand(()=>import('./AgendaV3').then(m=>m.AgendaV3)),NotesV3=onDemand(()=>import('./NotesV3').then(m=>m.NotesV3)),Agents=onDemand(()=>import('./Agents').then(m=>m.Agents)),FocusV2=onDemand(()=>import('./FocusV2').then(m=>m.FocusV2)),Progression=onDemand(()=>import('./Progression').then(m=>m.Progression)),Reminders=onDemand(()=>import('./RemindersPage').then(m=>m.Reminders));
const Profile=onDemand(()=>import('./WorkspacePages').then(m=>m.Profile)),Resources=onDemand(()=>import('./WorkspacePages').then(m=>m.Resources)),Settings=onDemand(()=>import('./WorkspacePages').then(m=>m.Settings)),EditorModal=onDemand(()=>import('./Editors').then(m=>m.EditorModal)),QuickChat=onDemand(()=>import('./QuickChat').then(m=>m.QuickChat));
const ensurePage:Record<Page,()=>Promise<void>>={dashboard:()=>Promise.resolve(),projects:Projects.ensure,tickets:TicketsV2.ensure,agenda:AgendaV3.ensure,notes:NotesV3.ensure,agents:Agents.ensure,focus:FocusV2.ensure,progression:Progression.ensure,reminders:Reminders.ensure,resources:Resources.ensure,profile:Profile.ensure,settings:Settings.ensure};
const warmUp=[...Object.values(ensurePage),EditorModal.ensure,QuickChat.ensure];
const mainNav=[{id:'dashboard',label:'Accueil',icon:LayoutDashboard},{id:'projects',label:'Projets',icon:FolderKanban},{id:'tickets',label:'Tickets',icon:Ticket},{id:'agenda',label:'Agenda',icon:CalendarDays},{id:'reminders',label:'Rappels',icon:BellRing},{id:'notes',label:'Notes',icon:StickyNote}] as const;
const toolNav=[{id:'agents',label:'Agents',icon:Sparkles},{id:'focus',label:'Focus',icon:Timer},{id:'progression',label:'Progression',icon:Trophy},{id:'resources',label:'Liens',icon:Link2}] as const;
const allNav=[...mainNav,...toolNav,{id:'profile' as const,label:'Profil',icon:Settings2},{id:'settings' as const,label:'Paramètres',icon:Settings2}];
/** Something a page should open as soon as it shows (set by the search palette). */
export type OpenTarget={kind:'note';id:string}|{kind:'event';id:string;date:string}|{kind:'conversation';agentId:string;id:string}|null;
function NavTimer(){const seconds=useSeconds();return <span className="nav-timer">{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,'0')}</span>;}
function ToastStack(){const {toasts,dismissToast}=useStatus();return <div className="toast-stack" aria-live="polite">{toasts.map(t=><div key={t.id} className={`toast ${t.error?'error':''} ${t.action?'has-action':''}`}>{t.error?<AlertCircle size={18}/>:<Check size={18}/>}<span>{t.text}</span>{t.action&&<button type="button" className="toast-action" onClick={()=>{t.action!.run();dismissToast(t.id);}}>{t.action.label}</button>}</div>)}</div>;}
export function App(){
  const {data,update,ready,loadError,saveError,toast,flush,retrySave,timer,recover}=useStore();
  const [recoveryError,setRecoveryError]=useState(''),[page,setPage]=useState<Page>('dashboard'),[editor,setEditor]=useState<Editor>(null),[search,setSearch]=useState(false),[shortcuts,setShortcuts]=useState(false),[selectedProject,setSelectedProject]=useState<string|null>(null);
  const [compact,setCompact]=useState(()=>localStorage.getItem('epidesk.sidebar')==='compact'),content=useRef<HTMLElement>(null);
  const [displayPage,setDisplayPage]=useState<Page>('dashboard'),[target,setTarget]=useState<OpenTarget>(null),[chat,setChat]=useState(false);
  const started=useRef(false);
  useReminders();
  useEffect(()=>{if(!ready||started.current)return;started.current=true;const start=data.settings.startPage;if(start!=='dashboard'){setPage(start);setDisplayPage(start);}},[ready,data.settings.startPage]);
  useEffect(()=>{if(!ready)return;const timeout=setTimeout(()=>{for(const ensure of warmUp)void ensure();},600);return()=>clearTimeout(timeout);},[ready]);
  // The next page is shown once its code is there and the current one has faded out.
  useEffect(()=>{const target=content.current;if(page===displayPage){if(target)target.inert=false;return;}let alive=true;const loaded=ensurePage[page](),show=()=>{void loaded.then(()=>{if(alive)setDisplayPage(page);});};if(!target||data.settings.reduceMotion||matchMedia('(prefers-reduced-motion: reduce)').matches){show();return()=>{alive=false;};}target.inert=true;const animation=target.animate([{opacity:1,transform:'translateY(0)'},{opacity:0,transform:'translateY(-5px)'}],{duration:90,easing:'ease-in',fill:'forwards'});void animation.finished.then(show).catch(()=>{});return()=>{alive=false;animation.cancel();};},[page,displayPage,data.settings.reduceMotion]);
  useLayoutEffect(()=>{if(content.current)content.current.inert=false;content.current?.scrollTo(0,0);if(data.settings.reduceMotion||matchMedia('(prefers-reduced-motion: reduce)').matches)return;const animation=content.current?.animate([{opacity:0,transform:'translateY(7px)'},{opacity:1,transform:'translateY(0)'}],{duration:210,easing:'cubic-bezier(.2,.8,.2,1)'});return()=>animation?.cancel();},[displayPage,data.settings.reduceMotion]);
  const navigate=(next:Page)=>{setPage(next);setSelectedProject(null);setTarget(null);content.current?.scrollTo(0,0);};
  const openProject=(id:string)=>{setPage('projects');setSelectedProject(id);};
  const openTarget=(next:NonNullable<OpenTarget>)=>{setSelectedProject(null);setTarget(next);setPage(next.kind==='note'?'notes':next.kind==='event'?'agenda':'agents');};
  // An agent's tool may ask for a page, a project, a note or an event to be shown.
  useEffect(()=>onAgentAction(action=>{if(action.type!=='open')return undefined;if(action.project)openProject(action.project);else if(action.note)openTarget({kind:'note',id:action.note});else if(action.event)openTarget({kind:'event',id:action.event.id,date:action.event.date});else navigate(action.page);return '';}),[]);
  useEffect(()=>{const handler=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setSearch(v=>!v);}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='j'){e.preventDefault();setChat(v=>!v);}if((e.ctrlKey||e.metaKey)&&e.key===','){e.preventDefault();setPage('settings');}if((e.ctrlKey||e.metaKey)&&e.key==='s'){e.preventDefault();void flush().then(()=>toast('Sauvegardé')).catch(()=>{});}if(e.key==='?'&&!(e.target instanceof HTMLInputElement||e.target instanceof HTMLTextAreaElement||(e.target instanceof HTMLElement&&e.target.isContentEditable)))setShortcuts(true);};window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler);},[flush,toast]);
  useEffect(()=>{if(!native)return;let dispose:(()=>void)|undefined;let active=true;void getCurrentWindow().onCloseRequested(async e=>{e.preventDefault();try{await flush();await getCurrentWindow().destroy();}catch(error){toast(`Sauvegarde impossible : ${errorText(error)}`,true);}}).then(fn=>{if(active)dispose=fn;else fn();});return()=>{active=false;dispose?.();};},[flush,toast]);
  const openTickets=useMemo(()=>data.tickets.filter(t=>!ticketDone(t,data)).length,[data.tickets,data.board]);
  // Reminders late or due today: the number shown beside « Rappels ». Worked out again when the page changes or a reminder does.
  const dueReminders=useMemo(()=>{const today=localDate();return data.reminders.filter(r=>!r.done&&r.at.slice(0,10)<=today).length;},[data.reminders,page]);
  if(loadError)return <div className="boot-screen"><AlertCircle size={36}/><h1>Impossible d’ouvrir la sauvegarde</h1><p>{loadError}</p><p>Les données existantes ont été conservées.</p><div className="row"><Button onClick={()=>location.reload()}>Réessayer</Button>{native&&<Button variant="primary" onClick={()=>{void importData().then(value=>value?recover(value):undefined).catch(e=>setRecoveryError(errorText(e)));}}>Restaurer une sauvegarde</Button>}</div>{recoveryError&&<p role="alert">{recoveryError}</p>}</div>;
  if(!ready)return <div className="boot-screen"><img src="/epitech-icon.png" width="54" alt="Epitech"/><Loader2 className="spin" size={22}/></div>;
  const light=data.settings.theme==='light'||data.settings.theme==='system'&&matchMedia('(prefers-color-scheme: light)').matches;
  const navButton=(item:typeof allNav[number])=>{const Icon=item.icon;return <button key={item.id} className={`nav-item ${page===item.id?'active':''}`} aria-current={page===item.id?'page':undefined} aria-label={item.label} onClick={()=>navigate(item.id)} title={compact?item.label:undefined}><Icon size={19} strokeWidth={1.75}/><span>{item.label}</span>{item.id==='tickets'&&openTickets>0&&<small>{openTickets}</small>}{item.id==='reminders'&&dueReminders>0&&<small>{dueReminders}</small>}{item.id==='focus'&&timer.running&&<NavTimer/>}</button>;};
  return <div className={`app-shell ${compact?'sidebar-compact':''}`}><a href="#main-content" className="skip-link">Aller au contenu</a><aside className="sidebar">
    <div className="sidebar-identity"><button className="brand" onClick={()=>navigate('dashboard')} aria-label="Epitech — accueil"><img src="/epitech-icon.png" width="34" height="34" alt=""/><span>Epitech<small>{data.profile.campus||'Lille'}</small></span></button></div>
    <nav aria-label="Navigation principale">{mainNav.map(navButton)}</nav><div className="nav-section" aria-hidden="true"><span>Outils</span></div><nav aria-label="Outils">{toolNav.map(navButton)}</nav>
    <div className="sidebar-bottom"><button className={`nav-item ${chat?'active':''}`} aria-pressed={chat} aria-label="Chat rapide" onClick={()=>setChat(v=>!v)} title={compact?'Chat rapide (Ctrl J)':'Ctrl J'}><MessagesSquare size={18}/><span>Chat rapide</span></button><button className="nav-item" onClick={()=>{void openLink('https://my.epitech.eu/').catch(e=>toast(errorText(e),true));}} title="Ouvrir My Epitech"><Link2 size={18}/><span>My Epitech</span></button>{navButton(allNav[allNav.length-1])}<button className={`sidebar-profile ${page==='profile'?'active':''}`} aria-label="Mon profil" onClick={()=>navigate('profile')}><Avatar size={32}/><span><strong>{data.profile.name||'Mon profil'}</strong><small>@{data.profile.handle||'étudiant'}</small></span></button></div>
  </aside><div className="workspace">
    <div className="shell-bar"><div className="shell-bar-side"><IconButton label={compact?'Développer le menu':'Réduire le menu'} className="collapse-nav shell-button" onClick={()=>setCompact(v=>{try{localStorage.setItem('epidesk.sidebar',v?'expanded':'compact');}catch{/* facultatif */}return !v;})}>{compact?<PanelLeftOpen size={17}/>:<PanelLeftClose size={17}/>}</IconButton></div>
      <button className="sidebar-search" onClick={()=>setSearch(true)} aria-label="Rechercher"><Search size={16}/><span>Rechercher ou créer…</span><kbd>Ctrl K</kbd></button>
      <div className="shell-bar-side is-end"><IconButton className="sidebar-theme shell-button" label={light?'Activer le thème sombre':'Activer le thème clair'} onClick={()=>update(d=>({...d,settings:{...d.settings,theme:light?'dark':'light'}}))}>{light?<Moon size={17}/>:<Sun size={17}/>}</IconButton></div></div>
    {saveError&&<div className="save-banner" role="alert"><AlertCircle size={16}/><span>{saveError}</span><Button onClick={retrySave}>Réessayer</Button></div>}
    <div className="content-panel"><main ref={content} tabIndex={-1} className={`main-content page-${displayPage}`} id="main-content">{displayPage==='dashboard'&&<DashboardV2 navigate={navigate} edit={setEditor} openProject={openProject}/>}{displayPage==='projects'&&<Projects edit={setEditor} selected={selectedProject} onSelect={setSelectedProject}/>} {displayPage==='tickets'&&<TicketsV2/>}{displayPage==='agenda'&&<AgendaV3 open={target?.kind==='event'?target:undefined}/>}{displayPage==='notes'&&<NotesV3 open={target?.kind==='note'?target.id:undefined}/>}{displayPage==='agents'&&<Agents open={target?.kind==='conversation'?target:undefined}/>}{displayPage==='focus'&&<FocusV2/>}{displayPage==='progression'&&<Progression openFocus={()=>navigate('focus')}/>}{displayPage==='reminders'&&<Reminders/>}{displayPage==='resources'&&<Resources/>}{displayPage==='profile'&&<Profile/>}{displayPage==='settings'&&<Settings/>}</main></div>
  </div><ToastStack/>
  {editor&&<EditorModal key={`${editor.type}-${editor.item?.id||'new'}`} editor={editor} onClose={()=>setEditor(null)}/>}{chat&&<QuickChat onClose={()=>setChat(false)} onExpand={(agentId,id)=>{setChat(false);if(id)openTarget({kind:'conversation',agentId,id});else navigate('agents');}}/>}
  {search&&<SearchPalette onClose={()=>setSearch(false)} navigate={navigate} edit={setEditor} openProject={openProject} openTarget={openTarget}/>}{shortcuts&&<Modal title="Raccourcis" onClose={()=>setShortcuts(false)}><div className="shortcut-list">{[['Rechercher','Ctrl K'],['Chat rapide','Ctrl J'],['Sauvegarder','Ctrl S'],['Paramètres','Ctrl ,'],['Raccourcis clavier','?'],['Fermer','Échap']].map(([title,key])=><div key={key}><span>{title}</span><kbd>{key}</kbd></div>)}</div></Modal>}</div>;
}
type Result={id:string;label:string;category:string;icon:React.ReactNode;text:string;run:()=>void};
const fold=(value:string)=>value.toLocaleLowerCase('fr').normalize('NFD').replace(/[̀-ͯ]/g,'');
function SearchPalette({onClose,navigate,edit,openProject,openTarget}:{onClose:()=>void;navigate:(p:Page)=>void;edit:(v:Editor)=>void;openProject:(id:string)=>void;openTarget:(t:NonNullable<OpenTarget>)=>void}){
  const {data,toast}=useStore();const [query,setQuery]=useState(''),[active,setActive]=useState(0);
  // The index is built once per opening; typing only filters it.
  const index=useMemo<Result[]>(()=>{const item=(id:string,label:string,category:string,icon:React.ReactNode,run:()=>void,extra=''):Result=>({id,label,category,icon,run,text:fold(`${label} ${extra}`)});return [
    ...allNav.map(n=>item(n.id,n.label,'Page',<n.icon size={18}/>,()=>navigate(n.id))),
    item('new-project','Créer un projet','Action',<Plus size={18}/>,()=>edit({type:'project'})),item('new-ticket','Créer un ticket','Action',<Plus size={18}/>,()=>edit({type:'ticket'})),
    ...data.projects.map(p=>item(p.id,p.name,'Projet',<ProjectIcon project={p} size={17}/>,()=>openProject(p.id),p.tags.join(' '))),
    ...data.tickets.map(t=>item(t.id,t.title,'Ticket',<Ticket size={18}/>,()=>edit({type:'ticket',item:t}),t.labels.join(' '))),
    ...data.notes.map(n=>item(n.id,n.title,'Note',<StickyNote size={18}/>,()=>openTarget({kind:'note',id:n.id}),`${n.tags.join(' ')} ${noteText(n.body,n.format).slice(0,4000)}`)),
    ...data.events.map(e=>item(e.id,e.title,`Agenda · ${readableDate(e.date)}`,<CalendarDays size={18}/>,()=>openTarget({kind:'event',id:e.id,date:e.date}),e.location)),
    ...data.reminders.filter(r=>!r.done).map(r=>item(r.id,r.title,`Rappel · ${describeMoment(r.at)}`,<BellRing size={18}/>,()=>navigate('reminders'),r.note)),...data.checklists.map(c=>item(c.id,c.title,'Checklist',<ListChecks size={18}/>,()=>navigate('reminders'),c.items.map(s=>s.text).join(' '))),
    ...data.resources.map(r=>item(r.id,r.name,'Lien',<Link2 size={18}/>,()=>{void openLink(r.url).catch(e=>toast(errorText(e),true));},`${r.category} ${r.note} ${r.url}`)),
    ...data.conversations.map(c=>item(c.id,c.title||'Discussion','Discussion',<MessageSquare size={18}/>,()=>openTarget({kind:'conversation',agentId:c.agentId,id:c.id}))),
  ];},[data.projects,data.tickets,data.notes,data.events,data.resources,data.conversations,data.reminders,data.checklists]);
  const actions=useMemo(()=>{const needle=fold(query.trim());if(!needle)return index.slice(0,12);const starts:Result[]=[],titles:Result[]=[],others:Result[]=[];for(const entry of index){const label=fold(entry.label);if(label.startsWith(needle))starts.push(entry);else if(label.includes(needle))titles.push(entry);else if(entry.text.includes(needle))others.push(entry);}return [...starts,...titles,...others].slice(0,12);},[index,query]);
  const choose=(i:number)=>{if(actions[i]){actions[i].run();onClose();}};
  return <Modal title="Rechercher" onClose={onClose}><div className="palette-search"><Search size={20}/><input autoFocus aria-label="Rechercher une action" placeholder="Projets, tickets, notes, agenda, liens…" value={query} onChange={e=>{setQuery(e.target.value);setActive(0);}} onKeyDown={e=>{if(e.key==='ArrowDown'){e.preventDefault();setActive(v=>Math.min(v+1,actions.length-1));}if(e.key==='ArrowUp'){e.preventDefault();setActive(v=>Math.max(0,v-1));}if(e.key==='Enter'){e.preventDefault();choose(active);}}}/></div><div className="palette-list">{actions.map((a,i)=><button className={i===active?'selected':''} key={`${a.category}-${a.id}`} onClick={()=>choose(i)}>{a.icon}<strong>{a.label}</strong><span>{a.category}</span></button>)}{!actions.length&&<p className="muted">Aucun résultat</p>}</div></Modal>;
}
